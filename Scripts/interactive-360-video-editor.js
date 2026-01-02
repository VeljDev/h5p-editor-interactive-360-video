/**
 * H5P Editor Interactive 360 Video
 * 
 * This file is a derivative work based on H5P Editor Interactive Video.
 * 
 * Original work:
 * Copyright (c) 2012-2014 Joubel AS
 * 
 * Modifications and extensions for Interactive 360 Video:
 * Copyright (c) 2025 Veljko Markovic, Lorenzo Sommaruga
 * 
 * Licensed under the MIT License.
 */

/*global H5PEditor, H5P, H5PIntegration*/
H5PEditor.widgets.interactive360Video = H5PEditor.Interactive360Video = (function ($) {

  var counter = 0;

  // Timeout and delay constants (milliseconds)
  const RESIZE_HANDLER_DELAY_MS = 10;
  const STOP_MOVING_CALLBACK_DELAY_MS = 50;
  const MESSAGE_POPUP_AUTO_HIDE_MS = 3000;
  const VALIDATION_WARNING_AUTO_HIDE_MS = 30000;
  const ADD_KEYFRAME_BUTTON_DELAY_MS = 50;
  const KEYFRAMES_LIST_RENDER_DELAY_MS = 100;

  // Throttle and performance constants
  const THROTTLE_60FPS_MS = 16; // ~60fps (16ms per frame)

  // Threshold and tolerance constants
  const KEYFRAME_TIME_TOLERANCE_SEC = 0.1;
  const CONTEXT_MENU_MAX_DISTANCE_PX = 300;
  const DRAG_ADJUSTMENT_OFFSET = 10;
  const STATIC_MARGIN_MULTIPLIER = 0.3;

  /**
   * Initialize interactive 360 video editor.
   *
   * @class H5PEditor.Interactive360Video
   * @param {Object} parent
   * @param {Object} field
   * @param {Object} params
   * @param {function} setValue
   */
  function Interactive360VideoEditor(parent, field, params, setValue) {
    var that = this;
    H5P.DragNBar.FormManager.call(this, parent.parent, {
      doneButtonLabel: t('done'),
      deleteButtonLabel: t('remove'),
      expandBreadcrumbButtonLabel: t('expandBreadcrumbButtonLabel'),
      collapseBreadcrumbButtonLabel: t('collapseBreadcrumbButtonLabel')
    }, 'interactive360video');

    this.parent = parent;
    this.field = field;

    this.resizeId = 'resize.iveditor-' + (counter++);

    this.findField(this.field.video, function (field) {
      if (field.field.type !== 'video') {
        throw t('notVideoField', {':path': that.field.video});
      }

      if (field.params !== undefined) {
        that.setVideo(field.params);
      }

      field.changes.push(function () {
        that.setVideo(field.params);
      });
    });

    this.findField(this.field.poster, function (field) {
      if (field.field.type !== 'image') {
        throw t('notImageField', {':path': that.field.poster});
      }

      if (field.params !== undefined) {
        that.setPoster(field.params);
      }

      field.changes.push(function () {
        that.setPoster(field.params);
      });
    });

    // Will be true only on first load of IV or if there's no video file
    this.freshVideo = (params === undefined || !parent.params.video.files);

    this.params = $.extend({
      interactions: [],
      bookmarks: [],
      endscreens: []
    }, params);
    setValue(field, this.params);

    this.children = [];

    this.passReadies = true;
    parent.ready(function () {
      that.passReadies = false;

      that.setActive();
    });

    H5P.$window.on('resize', function () {
      if (that.IV) {
        that.IV.trigger('resize');
      }
    });

    // Tour de editor
    this.currentTabIndex = 0;

    // When wizard changes step
    parent.on('stepChanged', function (event) {
      that.currentTabIndex = event.data.id;
      that.startGuidedTour(H5PEditor.Interactive360Video.GuidedTours.isOpen());
    });

    H5P.externalDispatcher.on('datainclipboard', function (event) {
      if (!that.libraries) {
        return;
      }
      var canPaste = !event.data.reset;
      if (canPaste) {
        canPaste = that.canPaste(H5P.getClipboard());
      }
      that.dnb.setCanPaste(canPaste);
    });
  }

  Interactive360VideoEditor.prototype = Object.create(H5P.DragNBar.FormManager.prototype);
  Interactive360VideoEditor.prototype.constructor = Interactive360VideoEditor;

  /**
   * Check if the clipboard can be pasted into IV.
   *
   * @param {Object} [clipboard] Clipboard data.
   * @return {boolean} True, if clipboard can be pasted.
   */
  Interactive360VideoEditor.prototype.canPaste = function (clipboard) {
    if (clipboard) {
      if (clipboard.from === Interactive360VideoEditor.clipboardKey &&
          (!clipboard.generic || this.supported(clipboard.generic.library))) {
        // Content comes from the same version of IV
        // Non generic part = must be custom content from ourselves
        return true;
      }
      else if (clipboard.generic && this.supported(clipboard.generic.library)) {
        // Supported library from another content type
        return true;
      }
    }

    return false;
  };

  /**
   * Must be changed if the semantics for the elements changes.
   * @private
   * @type {string}
   */
  Interactive360VideoEditor.clipboardKey = 'H5PEditor.Interactive360Video';
  /**
   * Find a field, then run the callback.
   *
   * @param {function} callback
   */
  Interactive360VideoEditor.prototype.findField = function (path, callback) {
    var that = this;
    this.parent.ready(function () {
      var field = H5PEditor.findField(path, that.parent);

      if (!field) {
        throw H5PEditor.t('core', 'unknownFieldPath', {':path': path});
      }

      callback(field);
    });
  };

  /**
   * Add "add item" items to chooser menu.
   *
   * @param {jQuery} $chooser - Chooser menu to attach the item to.
   * @param {string} textIndex - Index of text to be translated or text if not found.
   * @param {string} selector - Class name.
   * @param {function} action - Action for click.
   * @return {jQuery} Item for adding items.
   */
  Interactive360VideoEditor.prototype.setChooserItem = function ($chooser, textIndex, selector, action) {
    // Best effort for the item text
    var itemText = t(textIndex);
    if (itemText === '[Missing translation ' + textIndex + ']') {
      itemText = textIndex;
    }

    var self = this;

    var $item = $('<div/>', {
      'class': selector,
      html: itemText,
      role: 'button',
      tabindex: 0,
      on: {
        click: function () {
          action.call(self);
        }
      }
    });
    $item.data('default', itemText);
    $chooser.append($item);

    return $item;
  };

  /**
   * Attach a custom tooltip to a jQuery element.
   *
   * @param {jQuery} $element - Element to attach the tooltip to.
   * @param {string} textIndex - Index of text to be translated or text if not found.
   * @return {jQuery} Tooltip element.
   */
  Interactive360VideoEditor.prototype.setTooltip = function ($element, textIndex) {
    var that = this;
    // Best effort for the tooltip text
    var tooltipText = t(textIndex);
    if (tooltipText === '[Missing translation ' + textIndex + ']') {
      tooltipText = textIndex;
    }

    var $tooltip = $('<span>', {
      class: 'h5p-interactive-360-video-tooltip',
      html: tooltipText
    });

    $element
      .append($tooltip)
      .hover(undefined, function () {
        if (that.IV.$controls.find('.h5p-show').length === 0) {
          $(this).removeClass('h5p-no-tooltip');
        }
      })
      .click(function () {
        $(this).addClass('h5p-no-tooltip');
      });

    return $tooltip;
  };

  /**
   * Reposition/resize the tooltips.
   */
  Interactive360VideoEditor.prototype.resizeTooltips = function () {
    var that = this;
    /*
     * The tooltips should look like the dnb tooltips, but they lie within
     * the controls bar which overrides the dynamic size of $container. We
     * therefore get the first dnb tooltip and copy the current properties
     * to be set for each tooltip.
     */
    var $base = this.$bar.find('.h5p-dragnbar-tooltip').first();

    var tooltips = this.IV.$container.find('.h5p-interactive-360-video-tooltip');
    tooltips.each(function () {
      $(this).css('font-size', $base.css('font-size'));
      $(this).css('line-height', $base.css('line-height'));
      $(this).css('padding', $base.css('padding'));

      // Compute horizontal position (left aligned, centered, or right aligned to element)
      var left = $(this).parent().offset().left - $(this).outerWidth() / 2 < 0;
      var right = $(this).parent().offset().left + $(this).outerWidth() / 2 > that.IV.$container.width();
      var pos;
      if (left === right) {
        pos = -($(this).outerWidth() / 2) + $(this).parent().outerWidth() / 2;
      }
      else if (left) {
        pos = 0;
      }
      else {
        pos = -$(this).outerWidth() + $(this).parent().outerWidth();
      }
      $(this).css('left', pos + 'px');
    });
  };

  /**
   * Our tab has been set active. Create a new player if necessary.
   */
  Interactive360VideoEditor.prototype.setActive = function () {
    if (this.IV !== undefined) {
      // A video has been loaded, no need to recreate.
      // (but we can do some resizing :D)
      this.IV.trigger('resize');
      return;
    }

    // Reset css
    this.$editor.css({
      width: '',
      height: '',
      fontSize: ''
    });

    if (this.video === undefined) {
      this.$editor.html(this.noVideoSourceMessage(this.parent)).removeClass('h5p-interactive-360-video');
      return;
    }

    var that = this;

    this.IV = new H5P.Interactive360Video({
      interactive360Video: {
        video: {
          files: this.video,
          startScreenOptions: {
            poster: this.poster
          }
        },
        assets: this.params
      }
    }, H5PEditor.contentId);

    this.IV.editor = this;
    $(window).on(this.resizeId, function () {
      if (that.dnb) {
        that.dnb.resize();
        that.resizeTooltips();
      }
    });
    for (var i = 0; i < this.IV.interactions.length; i++) {
      this.processInteraction(this.IV.interactions[i], this.params.interactions[i]);
    }
    this.IV.on('controls', function () {
      if (!that.IV) {
        return; // Video source or poster may have changed – abort!
      }

      // Check if YouTube video was somehow loaded (should be caught earlier, but double-check)
      if (that.IV.video && that.IV.video.getHandlerName && that.IV.video.getHandlerName() === 'YouTube') {
        that.showYouTubeError();
        that.deleteIVInstance();
        return;
      }

      that.$bar = $('<div class="h5p-interactive-360-video-dragnbar">' + t('loading') + '</div>').prependTo(that.$editor);
      var interactions = findField('interactions', that.field.fields);
      var action = findField('action', interactions.field.fields);
      H5PEditor.LibraryListCache.getLibraries(
        action.options,
        function (libraries) {
          const allowedLibraries = libraries.filter(function (library) {
            return (library.name !== 'H5P.FreeTextQuestion' || H5PEditor.reportingIsAvailable === undefined) ? true : H5PEditor.reportingIsAvailable;
          });
          this.createDragNBar(allowedLibraries);
          this.setInteractionTitles();
          this.startGuidedTour();
          this.IV.trigger('dnbEditorReady');
        },
        that
      );

      that.setChooserItem(that.IV.controls.$bookmarksChooser, 'addBookmark', 'h5p-add-bookmark', that.addBookmark);
      that.setChooserItem(that.IV.controls.$endscreensChooser, 'addEndscreen', 'h5p-add-endscreen', that.addEndscreen);

      that.$bookmarksTooltip = that.setTooltip(that.IV.controls.$bookmarksButton, 'tooltipBookmarks');
      that.$endscreensTooltip = that.setTooltip(that.IV.controls.$endscreensButton.parent(), 'tooltipEndscreens');
    });
    this.IV.on('bookmarkAdded', that.bookmarkAdded, that);
    this.IV.on('endscreenAdded', that.endscreenAdded, that);
    this.IV.on('dnbEditorReady', that.resizeTooltips, that);
    
    var validationTriggered = false;
    var resizeHandler = function() {
      if (!validationTriggered && that.IV && that.IV.threeVideoElement) {
        var videoElement = that.IV.threeVideoElement;
        if (videoElement.videoWidth && videoElement.videoHeight) {
          validationTriggered = true;
          that.validate360Video();
          that.IV.off('resize', resizeHandler);
        }
      }
    };
    this.IV.on('resize', resizeHandler);
    
    this.IV.attach(this.$editor);

    this.$focusHandler = $('<div>', {
      'class': 'h5peditor-iv-focus-handler'
    }).click(function () {
      if (!that.dnb.focusedElement || !that.dnb.focusedElement.$element.is(':focus')) {

        that.$focusHandler.removeClass('show');
        that.IV.$overlay.removeClass('h5p-visible');
      }
    }).appendTo(this.IV.$videoWrapper);

    this.pToEm = (this.IV.width / this.IV.fontSize) / 100;
  };

  /**
   * Set custom interaction titles when libraries are registered.
   */
  Interactive360VideoEditor.prototype.setInteractionTitles = function () {
    var self = this;

    this.IV.interactions.forEach(function (interaction) {
      var title = self.findLibraryTitle(interaction.getLibraryName());
      if (!title) {
        title = self.IV.l10n.interaction;
      }

      interaction.setTitle(title);
    });

    this.$interactionTitle = $('<div>', {
      'class': 'h5p-interaction-button-title'
    }).appendTo(this.$editor);

  };

  Interactive360VideoEditor.prototype.showInteractionTitle = function (title, $interaction) {
    if (!this.$interactionTitle) {
      return;
    }

    var fontSize = parseInt(this.IV.$videoWrapper.css('font-size'), 10);
    var staticMargin = STATIC_MARGIN_MULTIPLIER * fontSize;

    var videoOffsetX = $interaction.position().left;
    var videoOffsetY = $interaction.position().top;
    var dnbOffsetY = this.$bar.height();

    this.$interactionTitle.html(title);

    var totalOffsetX = videoOffsetX - (this.$interactionTitle.outerWidth(true) / 2) + ($interaction.width() / 2);
    if (totalOffsetX < 0) {
      totalOffsetX = 0;
    }
    else if (totalOffsetX + this.$interactionTitle.outerWidth(true) > this.IV.$videoWrapper.width()) {
      totalOffsetX = this.IV.$videoWrapper.width() - this.$interactionTitle.outerWidth(true);
    }
    var totalOffsetY = videoOffsetY + dnbOffsetY - this.$interactionTitle.height() - 1;

    this.$interactionTitle.css({
      'left': totalOffsetX,
      'top': totalOffsetY - staticMargin
    }).addClass('show');
  };

  Interactive360VideoEditor.prototype.hideInteractionTitle = function () {
    if (!this.$interactionTitle) {
      return;
    }

    this.$interactionTitle.removeClass('show');
  };

  /**
   * Add bookmark
   */
  Interactive360VideoEditor.prototype.addBookmark = function () {
    var time = this.IV.video.getCurrentTime();

    for (var i = 0; i < this.params.bookmarks.length; i++) {
      if (this.params.bookmarks[i].time > time) {
        // Insert before this.
        break;
      }
    }

    var tenth = Math.floor(time * 10) / 10;
    if (this.checkMarkerSpace(tenth) === false) {
      return; // Not space for another bookmark
    }

    if (this.IV.controls.$bookmarksChooser.hasClass('h5p-show')) {
      this.IV.toggleBookmarksChooser(false, {keepStopped: true});
    }
    else if (this.IV.controls.$bookmarks) {
      this.IV.controls.$bookmarks.click();
    }

    this.IV.trigger('bookmarksChanged', {'index': i, 'number': 1});

    this.params.bookmarks.splice(i, 0, {
      time: time,
      label: t('newBookmark')
    });

    var $bookmark = this.IV.addBookmark(i, tenth);
    $bookmark.addClass('h5p-show');
    $bookmark.find('.h5p-bookmark-text').click();
  };

  /**
   * Add endscreen
   * @param {number} time - Time in s to put endscreen at.
   * @param {boolean} freshOnly - If true, the endscreen label will not pop up and only be included for fresh videos.
   */
  Interactive360VideoEditor.prototype.addEndscreen = function (time, freshOnly) {
    if (!this.freshVideo && freshOnly === true) {
      return;
    }

    time = time || this.IV.video.getCurrentTime();

    for (var i = 0; i < this.params.endscreens.length; i++) {
      if (this.params.endscreens[i].time > time) {
        // Insert before this.
        break;
      }
    }

    var tenth = Math.floor(time * 10) / 10;
    if (this.checkMarkerSpace(tenth) === false) {
      return; // Not space for another endscreen
    }

    if (this.IV.controls.$endscreensChooser.hasClass('h5p-show')) {
      this.IV.toggleEndscreensChooser(false, {keepStopped: true});
    }
    else if (this.IV.controls.$bookmarks) {
      this.IV.controls.$bookmarks.click();
    }

    this.IV.trigger('endscreensChanged', {'index': i, 'number': 1});

    this.params.endscreens.splice(i, 0, {
      time: time,
      label: H5P.Interactive360Video.humanizeTime(time) + ' ' + t('endscreen')
    });

    var $endscreen = this.IV.addEndscreen(i, tenth);
    if (!freshOnly) {
      $endscreen.addClass('h5p-show');
    }
  };

  /**
   * Check for blocked marker position.
   *
   * @param {number} tenth - Position to check in tenth.
   * @return {boolean} True if position was free.
   */
  Interactive360VideoEditor.prototype.checkMarkerSpace = function (tenth) {
    if (this.IV.bookmarksMap[tenth] !== undefined) {
      this.displayMessage(t('bookmarkAlreadyExists'));
      return false;
    }
    if (this.IV.endscreensMap[tenth] !== undefined) {
      this.displayMessage(t('endscreenAlreadyExists'));
      return false;
    }
    return true;
  };

  /**
   * Display a popup containing a message.
   *
   * @param {string} message
   */
  Interactive360VideoEditor.prototype.displayMessage = function (message) {
    var timeout;
    var $warning = $('<div/>', {
      'class': 'h5p-iv-message-popup',
      text: message,
      click: function () {
        clearTimeout(timeout);
        $warning.remove();
      }
    }).appendTo(this.$editor);

    timeout = setTimeout(function () {
      $warning.remove();
    }, MESSAGE_POPUP_AUTO_HIDE_MS);
  };

  /**
   * Gets called whenever a bookmark is added to the UI.
   *
   * @param {H5P.Event} event
   */
  Interactive360VideoEditor.prototype.bookmarkAdded = function (event) {
    var self = this;
    var $bookmark = event.data.bookmark;

    $('<a class="h5p-remove-bookmark" href="#"></a>')
      .appendTo($bookmark.find('.h5p-bookmark-label'))
      .click(function () {
        var id = $bookmark.data('id');
        self.params.bookmarks.splice(id, 1);
        self.IV.trigger('bookmarksChanged', {'index': id, 'number': -1});
        $bookmark.remove();
        self.IV.resumeVideo();
        return false;
      });

    // Click to edit label.
    $bookmark.find('.h5p-bookmark-text').click(function () {
      if ($bookmark.hasClass('h5p-force-show')) {
        return; // Double click
      }
      $bookmark.addClass('h5p-force-show');
      var $text = $(this);

      $text.css({overflow: 'visible'});

      var $input = $text.html('<input type="text" class="h5p-bookmark-input" style="width:' + ($text.width() - 19) + 'px" maxlength="255" value="' + $text.text() + '"/>')
        .children()
        .blur(function () {
          var newText = $input.val();
          if (H5P.trim(newText) === '') {
            newText = t('newBookmark');
          }
          $text.text(newText);
          $bookmark.removeClass('h5p-force-show').mouseover().mouseout();
          $text.css({overflow: 'hidden'});

          var id = $bookmark.data('id');
          self.params.bookmarks[id].label = newText;
          self.IV.controls.$bookmarksChooser.find('li:eq(' + id + ')').text(newText);
          self.IV.resumeVideo();
        })
        .keydown(function (event) {
          if (event.which === 13) {
            $input.blur();
          }
        })
        .focus();

      if ($input.val() === t('newBookmark')) {
        // Delete default value when editing
        $input.val('');
      }
    });
  };


  /**
   * Gets called whenever a endscreen is added to the UI.
   *
   * @param {H5P.Event} event
   */
  Interactive360VideoEditor.prototype.endscreenAdded = function (event) {
    var self = this;
    var $endscreen = event.data.endscreen;

    $('<a class="h5p-remove-endscreen" href="#"></a>')
      .appendTo($endscreen.find('.h5p-endscreen-label'))
      .click(function () {
        var id = $endscreen.data('id');
        self.params.endscreens.splice(id, 1);
        self.IV.trigger('endscreensChanged', {'index': id, 'number': -1});
        $endscreen.remove();
        return false;
      });
    self.IV.resumeVideo();
  };

  /**
   * Initialize the toolbar for creating interactivties.
   *
   * @param {Array} libraries
   */
  Interactive360VideoEditor.prototype.createDragNBar = function (libraries) {
    var that = this;

    this.libraries = libraries;
    this.dnb = new H5P.DragNBar(this.getButtons(libraries), this.IV.$videoWrapper, this.IV.$container, {libraries: libraries});
    this.dnb.overflowThreshold = 15;

    /**
     * @private
     * @param {string} lib uber name
     * @returns {boolean}
     */
    this.supported = function (lib) {
      for (var i = 0; i < libraries.length; i++) {
        if (libraries[i].restricted !== true && libraries[i].uberName === lib) {
          return true; // Library is supported and allowed
        }
      }

      return false;
    };


    this.dnb.on('paste', function (event) {
      var pasted = event.data;
      var options = {
        width: pasted.width,
        height: pasted.height,
        pasted: true
      };

      if (pasted.from === Interactive360VideoEditor.clipboardKey) {
        // Pasted content comes from the same version of IV

        if (!pasted.generic) {
          // Non generic part, must be a something not created yet
          that.dnb.focus(that.addInteraction(pasted.specific, options));
        }
        else if (that.supported(pasted.generic.library)) {
          // Has generic part and the generic libray is supported
          that.dnb.focus(that.addInteraction(pasted.specific, options));
        }
        else {
          that.showConfirmationDialog({
            headerText: H5PEditor.t('core', 'pasteError'),
            dialogText: H5PEditor.t('H5P.DragNBar', 'unableToPaste'),
            cancelText: ' ',
            confirmText: t('ok'),
          });
        }
      }
      else if (pasted.generic) {
        if (that.supported(pasted.generic.library)) {
          // Supported library from another content type

          if (pasted.specific.displayAsButton) {
            options.displayType = 'button';
          }
          options.action = pasted.generic;
          that.dnb.focus(that.addInteraction(pasted.generic.library, options));
        }
        else {
          that.showConfirmationDialog({
            headerText: H5PEditor.t('core', 'pasteError'),
            dialogText: H5PEditor.t('H5P.DragNBar', 'unableToPaste'),
            cancelText: ' ',
            confirmText: t('ok'),
          });
        }
      }
    });

    that.dnb.dnr.on('stoppedResizing', function (event) {
      // Find the interaction
      var interaction = that.interaction;
      if (!interaction && that.dnb && that.dnb.dnr && that.dnb.dnr.$element) {
        var $dnbElement = that.dnb.dnr.$element;
        if (that.IV && that.IV.interactions) {
          for (var i = 0; i < that.IV.interactions.length; i++) {
            var testInteraction = that.IV.interactions[i];
            if (testInteraction) {
              var $testElement = testInteraction.getElement();
              if ($testElement && $testElement.length && $testElement[0] === $dnbElement[0]) {
                interaction = testInteraction;
                break;
              }
            }
          }
        }
      }
      
      if (!interaction) {
        return;
      }
      
      interaction.setSize(event.data.width, event.data.height);

      if (event.data.left !== undefined && event.data.top !== undefined) {
        var containerStyle = window.getComputedStyle(that.dnb.$container[0]);
        var xPercent = event.data.left / (parseFloat(containerStyle.width) / 100);
        var yPercent = event.data.top / (parseFloat(containerStyle.height) / 100);
        interaction.setPosition(xPercent, yPercent);
        
        setTimeout(function() {
          if (that.IV && that.IV.regenerateYawPitch) {
            var $el = interaction.getElement();
            if ($el && $el.length && that.IV.$videoWrapper && that.IV.$videoWrapper.length) {
              var elementRect = $el[0].getBoundingClientRect();
              var containerRect = that.IV.$videoWrapper[0].getBoundingClientRect();
              
              var leftX = elementRect.left - containerRect.left;
              var topY = elementRect.top - containerRect.top;
              
              var leftPercent = (leftX / containerRect.width) * 100;
              var topPercent = (topY / containerRect.height) * 100;
              
              leftPercent = clampPercent(leftPercent);
              topPercent = clampPercent(topPercent);
              
              that.IV.regenerateYawPitch(interaction, leftPercent, topPercent);
            }
          }
        }, RESIZE_HANDLER_DELAY_MS);
      }
    });

    that.dnb.dialog.on('open', function () {
      that.dnb.dialog.disableOverlay = true;
    });

    var lastMouseUpEvent = null;
    $(document).on('mouseup.editor360', function(event) {
      lastMouseUpEvent = event;
    });

    var draggingInteraction = null;
    var dragMouseMoveHandler = null;

    this.dnb.dnd.startMovingCallback = function () {
      that.dnb.dnd.min = {x: 0, y: 0};
      that.dnb.dnd.max = {
        x: that.dnb.$container.width() - that.dnb.$element.outerWidth(),
        y: that.dnb.$container.height() - that.dnb.$element.outerHeight()
      };

      if (that.dnb.newElement) {
        that.dnb.dnd.adjust.x = DRAG_ADJUSTMENT_OFFSET;
        that.dnb.dnd.adjust.y = DRAG_ADJUSTMENT_OFFSET;
        that.dnb.dnd.min.y -= that.dnb.$list.height();
      }

      // Hide context menu when dragging starts
      if (that.dnb && that.dnb.blurAll) {
        that.dnb.blurAll();
      }
      if (that.dnb && that.dnb.focusedElement && that.dnb.focusedElement.hideContextMenu) {
        that.dnb.focusedElement.hideContextMenu();
      }
      
      if (that.dnb.newElement && that.dnb.dnd && that.dnb.dnd.$element) {
        var $newElement = that.dnb.dnd.$element;
        if ($newElement && $newElement.length) {
          var $dnbElement = $newElement.closest('.h5p-dragnbar-element');
          if ($dnbElement && $dnbElement.length && $dnbElement[0].dnbElement) {
            var dnbElement = $dnbElement[0].dnbElement;
            if (dnbElement && dnbElement.hideContextMenu) {
              dnbElement.hideContextMenu();
            }
          }
        }
      }

      var interaction = that.interaction;
      if (!interaction && that.dnb && that.dnb.dnd && that.dnb.dnd.$element) {
        var $dnbElement = that.dnb.dnd.$element;
        if (that.IV && that.IV.interactions) {
          for (var i = 0; i < that.IV.interactions.length; i++) {
            var testInteraction = that.IV.interactions[i];
            if (testInteraction) {
              var $testElement = testInteraction.getElement();
              if ($testElement && $testElement.length && $testElement[0] === $dnbElement[0]) {
                interaction = testInteraction;
                break;
              }
            }
          }
        }
      }

      if (interaction && that.IV && that.IV.regenerateYawPitch) {
        draggingInteraction = interaction;
        var $wrapper = that.IV.$videoWrapper;
        
        var lastUpdateTime = 0;
        var throttleDelay = THROTTLE_60FPS_MS;
        
        dragMouseMoveHandler = function(event) {
          if (!draggingInteraction || !$wrapper || !$wrapper.length) {
            return;
          }

          var now = Date.now();
          if (now - lastUpdateTime < throttleDelay) {
            return;
          }
          lastUpdateTime = now;

          if (that.dnb && that.dnb.blurAll) {
            that.dnb.blurAll();
          }
          if (that.dnb && that.dnb.focusedElement && that.dnb.focusedElement.hideContextMenu) {
            that.dnb.focusedElement.hideContextMenu();
          }
          if (that.dnb && that.dnb.dnd && that.dnb.dnd.$element) {
            var $draggedElement = that.dnb.dnd.$element;
            var $dnbWrapper = $draggedElement.closest('.h5p-dragnbar-element');
            if ($dnbWrapper && $dnbWrapper.length) {
              $dnbWrapper.find('.h5p-dragnbar-context-menu').hide();
              if ($dnbWrapper[0] && $dnbWrapper[0].dnbElement && $dnbWrapper[0].dnbElement.hideContextMenu) {
                $dnbWrapper[0].dnbElement.hideContextMenu();
              }
            }
          }

          var wrapperWidth = $wrapper.width();
          var wrapperHeight = $wrapper.height();
          var wrapperRect = $wrapper[0].getBoundingClientRect();
          
          if (wrapperWidth <= 0 || wrapperHeight <= 0) {
            return;
          }

          var mouseX = event.clientX - wrapperRect.left;
          var mouseY = event.clientY - wrapperRect.top;
          var mouseXPercent = (mouseX / wrapperWidth) * 100;
          var mouseYPercent = (mouseY / wrapperHeight) * 100;

          mouseXPercent = clampPercent(mouseXPercent);
          mouseYPercent = clampPercent(mouseYPercent);

          that.IV.regenerateYawPitch(draggingInteraction, mouseXPercent, mouseYPercent);
        };

        $(document).on('mousemove.editor360drag', dragMouseMoveHandler);
      }

      return true;
    };

    this.dnb.stopMovingCallback = function (x, y) {
      if (dragMouseMoveHandler) {
        $(document).off('mousemove.editor360drag', dragMouseMoveHandler);
        dragMouseMoveHandler = null;
      }

      var interaction = that.interaction;
      if (!interaction && draggingInteraction) {
        interaction = draggingInteraction;
      }
      if (!interaction && that.dnb && that.dnb.dnd && that.dnb.dnd.$element) {
        var $dnbElement = that.dnb.dnd.$element;
        if (that.IV && that.IV.interactions) {
          for (var i = 0; i < that.IV.interactions.length; i++) {
            var testInteraction = that.IV.interactions[i];
            if (testInteraction) {
              var $testElement = testInteraction.getElement();
              if ($testElement && $testElement.length && $testElement[0] === $dnbElement[0]) {
                interaction = testInteraction;
                break;
              }
            }
          }
        }
      }
      
      draggingInteraction = null;
      
      if (!interaction) {
        return;
      }
      
      interaction.positionLabel(that.IV.$videoWrapper.width());
      interaction.setPosition(x, y);
      
      setTimeout(function() {
        if (that.IV && that.IV.regenerateYawPitch) {
          var $wrapper = that.IV.$videoWrapper;
          if (!$wrapper || !$wrapper.length) {
            return;
          }
          
          var $el = interaction.getElement();
          if (!$el || !$el.length) {
            return;
          }
          
          var wrapperWidth = $wrapper.width();
          var wrapperHeight = $wrapper.height();
          var wrapperRect = $wrapper[0].getBoundingClientRect();
          
          if (wrapperWidth <= 0 || wrapperHeight <= 0) {
            return;
          }
          
          if (!lastMouseUpEvent) {
            return;
          }
          
          var mouseX = lastMouseUpEvent.clientX - wrapperRect.left;
          var mouseY = lastMouseUpEvent.clientY - wrapperRect.top;
          var mouseXPercent = (mouseX / wrapperWidth) * 100;
          var mouseYPercent = (mouseY / wrapperHeight) * 100;
          
          mouseXPercent = clampPercent(mouseXPercent);
          mouseYPercent = clampPercent(mouseYPercent);
          
          that.IV.regenerateYawPitch(interaction, mouseXPercent, mouseYPercent);
          
          var $interactionElement = interaction.getElement();
          if ($interactionElement && $interactionElement.length && that.dnb && that.dnb.focusedElement) {
            if (that.dnb.focusedElement.$element && 
                that.dnb.focusedElement.$element[0] === $interactionElement[0]) {
              if (that.dnb.focusedElement.contextMenu && that.dnb.focusedElement.hideContextMenu) {
                that.dnb.focusedElement.hideContextMenu();
              }
            }
          }
        }
      }, STOP_MOVING_CALLBACK_DELAY_MS);
    };

    this.dnb.dnd.releaseCallback = function () {
      // Edit element when it is dropped.
      if (that.dnb.newElement) {
        that.dnb.dnd.$element.dblclick();
        that.dnb.blurAll();
      }
    };
    that.IV.interactions.forEach(function (interaction) {
      if (interaction.getElement()) {
        var libraryName = interaction.getLibraryName();
        var options = {
          cornerLock: (libraryName === 'H5P.Image'),
          disableResize: (libraryName === 'H5P.Link') || interaction.isButton()
        };
        that.addInteractionToDnb(interaction, interaction.getElement(), options);
      }
    });

    if (that.IV.scaledFontSize) {
      that.dnb.dnr.setContainerEm(that.IV.scaledFontSize);
    }

    this.dnb.attach(this.$bar);

    this.dnb.setCanPaste(this.canPaste(H5P.getClipboard()));
  };

  /**
   * Create form for interaction.
   *
   * @param {H5P.Interactive360VideoInteraction} interaction
   * @param {Object} parameters
   */
  Interactive360VideoEditor.prototype.createInteractionForm = function (interaction, parameters) {
    var self = this;

    var $semanticFields = $('<div>', {
      'class': 'h5p-dialog-inner-semantics'
    });

    interaction.$form = $semanticFields;
    var interactions = findField('interactions', this.field.fields);

    var interactionFields = H5PEditor.$.extend(true, [], interactions.field.fields);

    var type = interaction.getLibraryName();

    if (Interactive360VideoEditor.XAPI_QUESTION_TYPES.indexOf(type) === -1) {
      hideFields(interactionFields, ['adaptivity']);
    }
    if (type === 'H5P.Nil') {
      hideFields(interactionFields, ['displayType']);
    }
    if (type !== 'H5P.Text' && type !== 'H5P.Image') {
      hideFields(interactionFields, ['goto']);
    }
    if (['H5P.Text', 'H5P.Image', 'H5P.Link', 'H5P.Table'].indexOf(type) === -1) {
      hideFields(interactionFields, ['visuals']);
    }
    if (type === 'H5P.Summary') {
      var adaptivityFields = findField('adaptivity', interactionFields);
      hideFields(adaptivityFields.fields, ['requireCompletion']);
    }

    if (parameters.visuals === undefined) {

      if (type === 'H5P.Image') {
        parameters.visuals = {
          backgroundColor: 'rgba(0,0,0,0)',
          boxShadow: true
        };
      }
      else if (type === 'H5P.Link') {
        parameters.visuals = {
          backgroundColor: 'rgba(0,0,0,0.5)',
          boxShadow: true
        };
      }
    }

    if (type === 'H5P.Link' || type === 'H5P.GoToQuestion' || type === 'H5P.IVHotspot') {
      var field = findField('displayType', interactionFields);
      field.default = 'poster';
      field.widget = 'none';

      var labelField = findField('label', interactionFields);
      labelField.widget = 'none';

      if (type === 'H5P.GoToQuestion' && parameters.pause === undefined) {
        parameters.pause = true;
      }
    }

    if (type === 'H5P.Image') {
      const field = findField('displayType', interactionFields);
      field.default = 'poster';
    }

    H5PEditor.processSemanticsChunk(interactionFields, parameters, $semanticFields, self);

    var pos = interactionFields.map(function (field) {
      return field.type;
    }).indexOf('library');
    if (pos > -1) {
      self.children[pos].hide();
    }

    self.setLibraryName(interaction.$form, type);
  };

  /**
   * Process interaction.
   *
   * @param {H5P.Interactive360VideoInteraction} interaction
   * @param {Object} parameters
   */
  Interactive360VideoEditor.prototype.processInteraction = function (interaction, parameters) {
    var self = this;
    var type = interaction.getLibraryName();
    
    this.createInteractionForm(interaction, parameters);

    // Keep track of form elements
    interaction.children = this.children;
    this.children = undefined;

    var interactionFields = self.getInteractionFields(interaction);

    if (interactionFields.duration.$item) {
      interactionFields.duration.$item.addClass('h5peditor-interaction-duration');
    }

    if (interactionFields.pause.$item) {
      interactionFields.pause.$item.addClass('h5peditor-interaction-pause');
    }

    if (interactionFields.label.$item) {
      interactionFields.label.$item.addClass('h5peditor-interaction-label');

      var $displayTypeRadios = $('.h5p-image-radio-button-group input:radio', interaction.$form);
      var $labelWrapper = interactionFields.label.$item;

      $displayTypeRadios.change(function () {
        $labelWrapper.toggleClass('hide', !interaction.isButton());
        if (!interaction.isButton() && interactionFields.pause.$item) {
          interactionFields.pause.$input[0].checked = true;
          interactionFields.pause.$input.trigger('change');
        }
      });

      $labelWrapper.toggleClass('hide', !interaction.isButton());
    }

    if (interactionFields.buttonOnMobile.$item) {
      var $buttonOnMobile = interactionFields.buttonOnMobile.$item;

      if (type == 'H5P.Image') {
        $displayTypeRadios.change(function () {
          $buttonOnMobile.toggleClass('hide', interaction.isButton());
        });

        $buttonOnMobile.addClass((interaction.isButton() ? 'hide' : ''));
      }
      else {
        $buttonOnMobile.remove();
      }
    }

    if (interactionFields.visuals.$group) {
      $('.h5p-image-radio-button-group input:radio', interaction.$form).change(function () {
        interactionFields.visuals.$group.toggleClass('hide', $(this).val() !== 'poster');
      });

      interactionFields.visuals.$group.toggleClass('hide', parameters.displayType !== 'poster');
    }

    if (interactionFields.dynamic && interactionFields.dynamic.$item) {
      var $dynamicCheckbox = interactionFields.dynamic.$item.find('input[type="checkbox"]');
      var $durationField = interactionFields.duration.$item;
      
      var $keyframesContainer = $('<div>', {
        'class': 'h5p-keyframes-display field'
      });
      
      var $keyframesLabelWrapper = $('<div>', {
        'class': 'h5p-keyframes-label-wrapper'
      });
      
      var $keyframesLabel = $('<label>', {
        'class': 'h5peditor-label',
        'text': t('keyframes')
      });
      $keyframesLabelWrapper.append($keyframesLabel);
      
      var $toggleButton = $('<button>', {
        'type': 'button',
        'class': 'h5p-keyframes-toggle',
        'aria-label': t('toggleKeyframes') || 'Toggle keyframes list',
        'title': t('toggleKeyframes') || 'Toggle keyframes list',
        'click': function(e) {
          e.preventDefault();
          e.stopPropagation();
          $keyframesList.toggleClass('h5p-keyframes-collapsed');
          $toggleButton.toggleClass('h5p-keyframes-collapsed');
          var isExpanded = !$keyframesList.hasClass('h5p-keyframes-collapsed');
          $toggleButton.attr('aria-expanded', isExpanded);
        }
      });
      $toggleButton.attr('aria-expanded', 'true'); // Initially expanded
      $keyframesLabelWrapper.append($toggleButton);
      $keyframesContainer.append($keyframesLabelWrapper);
      
      var $keyframesList = $('<div>', {
        'class': 'h5p-keyframes-list'
      });
      $keyframesContainer.append($keyframesList);
      
      var renderKeyframesList = function() {
        $keyframesList.empty();
        
        if (!parameters.keyframes || !Array.isArray(parameters.keyframes) || parameters.keyframes.length === 0) {
          $keyframesList.append($('<div>', {
            'class': 'h5p-keyframes-empty',
            'text': t('noKeyframes')
          }));
          return;
        }
        
        // Sort keyframes by time
        var sortedKeyframes = parameters.keyframes.slice().sort(function(a, b) {
          return (a.time || 0) - (b.time || 0);
        });
        
        sortedKeyframes.forEach(function(keyframe, index) {
          var $keyframeItem = $('<div>', {
            'class': 'h5p-keyframe-item'
          });
          
          var formatTimeWithMilliseconds = function(seconds) {
            if (seconds === undefined || seconds === null || isNaN(seconds)) {
              return '0:00.000';
            }
            if (H5PEditor && H5PEditor.Timecode && typeof H5PEditor.Timecode.formatTime === 'function') {
              return H5PEditor.Timecode.formatTime(seconds);
            }
            var totalSeconds = Math.floor(seconds);
            var milliseconds = Math.floor((seconds - totalSeconds) * 1000);
            var minutes = Math.floor(totalSeconds / 60);
            var secs = totalSeconds % 60;
            var millisecondsStr = milliseconds.toString();
            while (millisecondsStr.length < 3) {
              millisecondsStr = '0' + millisecondsStr;
            }
            return minutes + ':' + (secs < 10 ? '0' : '') + secs + '.' + millisecondsStr;
          };
          
          var timeStr = formatTimeWithMilliseconds(keyframe.time || 0);
          // Convert radians to degrees for display
          var yawDegrees = (keyframe.yaw || 0) * 180 / Math.PI;
          var pitchDegrees = (keyframe.pitch || 0) * 180 / Math.PI;
          var yawStr = yawDegrees.toFixed(2) + '°';
          var pitchStr = pitchDegrees.toFixed(2) + '°';
          
          $keyframeItem.append($('<span>', {
            'class': 'h5p-keyframe-time',
            'text': 'Time: ' + timeStr
          }));
          $keyframeItem.append($('<span>', {
            'class': 'h5p-keyframe-yaw',
            'text': 'Yaw: ' + yawStr
          }));
          $keyframeItem.append($('<span>', {
            'class': 'h5p-keyframe-pitch',
            'text': 'Pitch: ' + pitchStr
          }));
          
          var $removeBtn = $('<button>', {
            'type': 'button',
            'class': 'h5p-keyframe-remove',
            'text': t('keyframeRemove'),
            'click': function(e) {
              e.preventDefault();
              e.stopPropagation();
              
              var keyframeIndex = parameters.keyframes.indexOf(keyframe);
              if (keyframeIndex >= 0) {
                parameters.keyframes.splice(keyframeIndex, 1);
                renderKeyframesList(); // Re-render list
                
                // Refresh keyframe markers on timeline
                setTimeout(function() {
                  if (self.IV && self.IV.addSliderInteractions && typeof self.IV.addSliderInteractions === 'function') {
                    self.IV.addSliderInteractions();
                  }
                }, 0);
              }
            }
          });
          $keyframeItem.append($removeBtn);
          
          $keyframesList.append($keyframeItem);
        });
      };
      
      var toggleDynamicFields = function() {
        var isDynamic = $dynamicCheckbox.is(':checked');
        
        if ($durationField) {
          $durationField.toggleClass('hide', isDynamic);
        }
        
        $keyframesContainer.toggleClass('hide', !isDynamic);
        
        if (isDynamic) {
          renderKeyframesList();
        }
        
        setTimeout(function() {
          if (self.IV && self.IV.addSliderInteractions && typeof self.IV.addSliderInteractions === 'function') {
            self.IV.addSliderInteractions();
          }
        }, 0);
      };

      $keyframesContainer.insertAfter(interactionFields.dynamic.$item);
      
      var isInitiallyDynamic = parameters.dynamic === true;
      if (!isInitiallyDynamic) {
        $keyframesContainer.addClass('hide');
      }
      
      toggleDynamicFields();
      $dynamicCheckbox.on('change', toggleDynamicFields);
      
      interaction.renderKeyframesList = renderKeyframesList;
      
      setTimeout(function() {
        if (parameters.dynamic) {
          renderKeyframesList();
        }
      }, KEYFRAMES_LIST_RENDER_DELAY_MS);
    }

    // Create require completion instances for content types with scores.
    // Summary is filtered out because it can't be retried.
    var eligibleForRequireCompletion = Interactive360VideoEditor.XAPI_QUESTION_TYPES
      .filter(function (questionType) {
        return questionType !== 'H5P.Summary';
      }).indexOf(interaction.getLibraryName()) >= 0;

    if (eligibleForRequireCompletion) {
      new H5PEditor.Interactive360Video.RequireCompletion(self, interaction);
    }

    interaction.on('display', function (event) {
      var $interaction = event.data;
      // Customize rendering of interaction
      self.newInteraction(interaction, $interaction);
    });

    // Find library field instance
    var libraryFieldInstance;
    for (var i = 0; i < interaction.children.length; i++) {
      if (interaction.children[i] instanceof H5PEditor.Library) {
        libraryFieldInstance = interaction.children[i];
      }
    }

    if (libraryFieldInstance) {
      /**
       * Callback for when library changes.
       *
       * @private
       */
      var libraryChange = function () {
        var lib = libraryFieldInstance.currentLibrary.split(' ')[0];
        if (lib !== 'H5P.Image') {
          return;
        }

        /**
         * Callback for when image changes.
         *
         * @private
         * @param {Object} newParams
         */
        var imageChange = function (newParams) {
          if (newParams !== undefined && newParams.width !== undefined && newParams.height !== undefined) {
            self.setImageSize(parameters, newParams);
          }
        };

        // Add callback to the correct field
        libraryFieldInstance.forEachChild(function (child) {
          if (child.field.name === 'file') {
            child.changes.push(imageChange);
            return true;
          }
        });
      };

      // Add callback
      libraryFieldInstance.changes.push(libraryChange);
      if (libraryFieldInstance.children !== undefined) {
        // Trigger right away
        libraryChange();
      }
    }

    if (parameters.pasted) {
      if (type === 'H5P.Image' && parameters.action.params.file !== undefined) {
        self.setImageSize(parameters, parameters.action.params.file);
      }
      delete parameters.pasted;
    }
  };

  /**
   * Get interaction fields from interaction children
   * @param {Object} interaction
   * @return {Object} All interaction fields as object properties
   */
  Interactive360VideoEditor.prototype.getInteractionFields = function (interaction) {
    return interaction.children.reduce(function (prev, child) {
      if (child.field && child.field.name) {
        prev[child.field.name] = child;
      }
      return prev;
    }, {});
  };

  /**
   * Help set size for new images and keep aspect ratio.
   *
   * @param {object} parameters
   * @param {object} newParams
   */
  Interactive360VideoEditor.prototype.setImageSize = function (parameters, newParams) {
    if (newParams === undefined || newParams.width === undefined || newParams.height === undefined) {
      return;
    }
    var self = this;

    // Avoid to small images
    var fontSize = Number(self.IV.$videoWrapper.css('fontSize').replace('px', ''));
    if (newParams.width < fontSize) {
      newParams.width = fontSize;
    }
    if (newParams.height < fontSize) {
      newParams.height = fontSize;
    }

    // Reduce height for tiny images, stretched pixels looks horrible
    var suggestedHeight = newParams.height / fontSize;
    if (suggestedHeight < parameters.height) {
      parameters.height = suggestedHeight;
    }

    // Calculate new width
    parameters.width = (parameters.height * (newParams.width / newParams.height));
  };

  /**
   * Add library name to library form.
   *
   * @param {H5P.jQuery} $form
   *   Interaction view form
   * @param {string} libraryType
   *   Library type, e.g. H5P.Blanks
   */
  Interactive360VideoEditor.prototype.setLibraryName = function ($form, libraryType) {
    var libraryName = libraryType.replace('.', '-').toLowerCase() + '-library';
    var $libraryForm = $form.children('.library');
    $libraryForm.addClass(libraryName);
  };

  /**
   * Add confirmation dialog to button.
   * @param {object} dialogOptions Dialog options.
   * @param {function} [handleActions] Handle both actions Confirmed and Canceled.
   */
  Interactive360VideoEditor.prototype.showConfirmationDialog = function (dialogOptions, handleActions) {
    const confirmationDialog = new H5P.ConfirmationDialog(dialogOptions)
      .appendTo(document.body);

    if (handleActions) {
      confirmationDialog.on('confirmed', () => handleActions(true));
      confirmationDialog.on('canceled', () => handleActions(false));
    }

    confirmationDialog.show(this.$item.offset().top);
  };

  /**
   *
   * @param interaction
   */
  Interactive360VideoEditor.prototype.openInteractionDialog = function (interaction) {
    var that = this;
    if (that.lastState !== H5P.Video.PAUSED && that.lastState !== H5P.Video.ENDED) {
      // Pause video
      that.IV.video.pause();
    }

    /**
     * The user has clicked delete, remove the element.
     * @private
     */
    const handleFormRemove = function (e) {
      // Confirm deletion
      that.showConfirmationDialog({
        headerText: t('deleteInteractionTitle'),
        dialogText: t('removeInteraction'),
        cancelText: t('cancel'),
        confirmText: t('confirm'),
      }, confirmFlag => {
        if (confirmFlag) {
          that.getFormManager().closeFormUntil(0);
          that.removeInteraction(interaction);
          that.IV.addSliderInteractions();
          that.dnb.blurAll();
        }
      });
      e.preventRemove = true;
    };
    that.on('formremove', handleFormRemove);

    /**
     * The user is done editing, save and update the display.
     * @private
     */
    const handleFormdone = function () {
      for (var i = 0; i < interaction.children.length; i++) {
        interaction.children[i].validate();
      }

      // Remove interaction from display
      interaction.remove(true);

      // Recreate content instance
      interaction.reCreate();

      // Make sure the element is inside the container the next time it's displayed
      interaction.fit = true;

      // Check if we should show again
      interaction.toggle(that.IV.video.getCurrentTime(), true);
      if (interaction.isVisible()) {
        for (let i = 0; i < this.IV.interactions.length; i++) {
          if (this.IV.interactions[i] === interaction) {
            this.IV.visibleInteractions.push(i);
          }
        }
      }

      if (that.dnb) {
        that.dnb.blurAll();
      }
    };
    that.on('formdone', handleFormdone);

    /**
     * Remove event listeners on form close
     * @private
     */
    const handleFormclose = function () {
      that.IV.addSliderInteractions();
      //interaction.focus(); ?????
      that.off('formremove', handleFormRemove);
      that.off('formdone', handleFormdone);
      that.off('formclose', handleFormclose);
    };
    that.on('formclose', handleFormclose);

    // Open a new form pane with the element form
    const libraryField = H5PEditor.findField('action', interaction);
    that.openForm(libraryField, interaction.$form[0], 'h5p-interactive360video-editor');

    interaction.trigger('openEditDialog');

    // Blur context menu when opening dialog
    setTimeout(function () {
      that.dnb.blurAll();
    }, 0);
  };

  /**
   * Add interaction to drag n bar and initialize listeners.
   * @param {H5P.Interactive360VideoInteraction} interaction Interaction
   * @param {H5P.jQuery} $interaction Interaction element
   * @param {Object} [options] Options for new dnb element
   */
  Interactive360VideoEditor.prototype.addInteractionToDnb = function (interaction, $interaction, options) {
    var that = this;
    var newDnbElement = that.dnb.add($interaction, interaction.getClipboardData(), options);
    var createdNewElement = interaction.setDnbElement(newDnbElement);

    if (!interaction.isButton()) {
      // For posters, we don't want the elements inside the interaction to be tabbable in the editor.
      $interaction.find('.h5p-interaction-inner').find('*').attr('tabindex', '-1');
    }

    // New DragNBarElement was set, register listeners
    if (createdNewElement) {
      // Add "Set Keyframe" button to context menu for dynamic interactions
      // Store the interaction reference directly on the DragNBar element for easy access
      if (newDnbElement.$element) {
        newDnbElement.$element.data('interaction', interaction);
        newDnbElement.$element.data('interaction-index', function() {
          for (var idx = 0; idx < that.IV.interactions.length; idx++) {
            if (that.IV.interactions[idx] === interaction) {
              return idx;
            }
          }
          return -1;
        }());
      }
      
      // Use a function that will be called when the context menu appears
      var addKeyframeButtonToMenu = function() {
        // Only proceed if this menu belongs to newDnbElement
        // Check if newDnbElement is the currently focused element
        if (!that.dnb || !that.dnb.focusedElement || that.dnb.focusedElement !== newDnbElement) {
          return;
        }
        
        // Use setTimeout to ensure menu is in DOM
        setTimeout(function() {
          // Find the context menu - it should be visible and associated with this element
          // Find menu that belongs to newDnbElement, not just any visible menu
          var $menu = null;
          
          // Try to find menu by checking if it's near our element AND if newDnbElement is focused
          var $allMenus = $('.h5p-dragnbar-context-menu:visible');
          if ($allMenus.length === 0) {
            return;
          }
          
          // Find the menu that belongs to newDnbElement by checking proximity
          if (newDnbElement.$element) {
            var $ourElement = newDnbElement.$element;
            var elementRect = $ourElement[0].getBoundingClientRect();
            var closestMenu = null;
            var closestDistance = Infinity;
            
            // Find the menu closest to our element
            $allMenus.each(function() {
              var menuRect = this.getBoundingClientRect();
              var distance = Math.sqrt(
                Math.pow(menuRect.left - elementRect.left, 2) + 
                Math.pow(menuRect.top - elementRect.top, 2)
              );
              if (distance < closestDistance && distance < CONTEXT_MENU_MAX_DISTANCE_PX) {
                closestDistance = distance;
                closestMenu = this;
              }
            });
            
            if (closestMenu) {
              $menu = $(closestMenu);
            }
          }
          
          // If we still don't have a menu, try the first visible one (fallback)
          if (!$menu || $menu.length === 0) {
            $menu = $allMenus.first();
          }
          
          if (!$menu || $menu.length === 0) {
            return;
          }
          
          // Find the interaction parameters
          var interactionIndex = -1;
          var interactionParams = null;
          var foundInteraction = null;
          
          // First try to get interaction from element data (most reliable)
          if (newDnbElement.$element) {
            foundInteraction = newDnbElement.$element.data('interaction');
            // Recalculate index dynamically instead of using stored index (which might be stale)
            if (foundInteraction) {
              for (var idx = 0; idx < that.IV.interactions.length; idx++) {
                if (that.IV.interactions[idx] === foundInteraction) {
                  interactionIndex = idx;
                  break;
                }
              }
              // Validate index and get params
              if (interactionIndex >= 0 && interactionIndex < that.params.interactions.length) {
                interactionParams = that.params.interactions[interactionIndex];
              }
            }
          }
          
          // Fallback: Find interaction by matching the DragNBar element
          if (!foundInteraction) {
            for (var j = 0; j < that.IV.interactions.length; j++) {
              var testInteraction = that.IV.interactions[j];
              if (testInteraction.getDnbElement && testInteraction.getDnbElement() === newDnbElement) {
                interactionIndex = j;
                interactionParams = that.params.interactions[j];
                foundInteraction = testInteraction;
                break;
              }
            }
          }
          
          // Fallback: If we couldn't find it via getDnbElement, try matching $element
          if (!foundInteraction && newDnbElement.$element) {
            for (var j = 0; j < that.IV.interactions.length; j++) {
              var testInteraction = that.IV.interactions[j];
              if (testInteraction.$element && testInteraction.$element[0] === newDnbElement.$element[0]) {
                interactionIndex = j;
                interactionParams = that.params.interactions[j];
                foundInteraction = testInteraction;
                break;
              }
            }
          }
          
          // Check if interaction is dynamic
          if (interactionParams && interactionParams.dynamic === true) {
            // Find the button group container (where other buttons live)
            var $buttonGroup = $menu.find('.h5p-context-menu-buttons');
            if ($buttonGroup.length === 0) {
              // Fallback: if button group doesn't exist, use menu directly
              $buttonGroup = $menu;
            }
            
            // Check if THIS interaction's button already exists in THIS menu
            // Store interaction index as data attribute on button to identify which interaction it belongs to
            var existingButton = $buttonGroup.find('.h5p-add-keyframe-button[data-interaction-index="' + interactionIndex + '"]');
            if (existingButton.length > 0) {
              return; // This interaction's button already exists in this menu
            }
            
            // Create the "Set Keyframe" button - match structure of other context menu buttons
            var $btn = $('<div>', {
              'class': 'h5p-dragnbar-context-menu-button h5p-add-keyframe-button',
              'role': 'button',
              'tabindex': '0',
              'aria-label': t('setKeyframe') || 'Set Keyframe',
              'title': t('setKeyframe') || 'Set Keyframe',
              'data-interaction-index': interactionIndex, // Store which interaction this button belongs to
              'click': function(e) {
                e.preventDefault();
                e.stopPropagation();
                
                // Handle keyboard navigation (Enter/Space)
                if (e.type === 'keydown' && e.which !== 13 && e.which !== 32) {
                  return;
                }
                
                // Re-find the correct interaction parameters when clicked
                // Don't rely on closure variables that might be stale or wrong
                var clickInteractionIndex = -1;
                var clickInteractionParams = null;
                var clickFoundInteraction = null;
                
                // First try to get interaction from element data (most reliable)
                if (newDnbElement.$element) {
                  clickFoundInteraction = newDnbElement.$element.data('interaction');
                  // Recalculate index dynamically instead of using stored index (which might be stale)
                  if (clickFoundInteraction) {
                    for (var idx = 0; idx < that.IV.interactions.length; idx++) {
                      if (that.IV.interactions[idx] === clickFoundInteraction) {
                        clickInteractionIndex = idx;
                        break;
                      }
                    }
                    // Validate index and get params
                    if (clickInteractionIndex >= 0 && clickInteractionIndex < that.params.interactions.length) {
                      clickInteractionParams = that.params.interactions[clickInteractionIndex];
                    }
                  }
                }
                
                // Fallback: Find interaction by matching the DragNBar element
                if (!clickFoundInteraction) {
                  for (var j = 0; j < that.IV.interactions.length; j++) {
                    var testInteraction = that.IV.interactions[j];
                    if (testInteraction.getDnbElement && testInteraction.getDnbElement() === newDnbElement) {
                      clickInteractionIndex = j;
                      clickInteractionParams = that.params.interactions[j];
                      clickFoundInteraction = testInteraction;
                      break;
                    }
                  }
                }
                
                // Fallback: If we couldn't find it via getDnbElement, try matching $element
                if (!clickFoundInteraction && newDnbElement.$element) {
                  for (var j = 0; j < that.IV.interactions.length; j++) {
                    var testInteraction = that.IV.interactions[j];
                    if (testInteraction.$element && testInteraction.$element[0] === newDnbElement.$element[0]) {
                      clickInteractionIndex = j;
                      clickInteractionParams = that.params.interactions[j];
                      clickFoundInteraction = testInteraction;
                      break;
                    }
                  }
                }
                
                // Final fallback: Try to find by matching the focused element
                if (!clickFoundInteraction && that.dnb && that.dnb.focusedElement) {
                  var focusedElement = that.dnb.focusedElement;
                  for (var j = 0; j < that.IV.interactions.length; j++) {
                    var testInteraction = that.IV.interactions[j];
                    if (testInteraction.getDnbElement && testInteraction.getDnbElement() === focusedElement) {
                      clickInteractionIndex = j;
                      clickInteractionParams = that.params.interactions[j];
                      clickFoundInteraction = testInteraction;
                      break;
                    }
                  }
                }
                
                // If we still couldn't find the interaction, abort
                if (!clickInteractionParams || !clickFoundInteraction) {
                  return;
                }
                
                // Get current video time
                var currentTime = that.IV.video.getCurrentTime();
                
                // Get current interaction yaw/pitch from parameters
                var currentYaw = clickInteractionParams.yaw || 0;
                var currentPitch = clickInteractionParams.pitch || 0;
                
                // Initialize keyframes array if it doesn't exist
                if (!clickInteractionParams.keyframes) {
                  clickInteractionParams.keyframes = [];
                }
                
                // Check if keyframe already exists at this time (within tolerance)
                var existingIndex = -1;
                for (var k = 0; k < clickInteractionParams.keyframes.length; k++) {
                  if (Math.abs(clickInteractionParams.keyframes[k].time - currentTime) < KEYFRAME_TIME_TOLERANCE_SEC) {
                    existingIndex = k;
                    break;
                  }
                }
                
                // Create keyframe data object
                var keyframeData = {
                  time: currentTime,
                  yaw: currentYaw,
                  pitch: currentPitch
                };
                
                // Direct array modification to keep closure parameters in sync
                if (existingIndex >= 0) {
                  // Update existing keyframe
                  clickInteractionParams.keyframes[existingIndex] = keyframeData;
                } else {
                  // Add new keyframe
                  clickInteractionParams.keyframes.push(keyframeData);
                }
                
                // Sort keyframes by time
                clickInteractionParams.keyframes.sort(function(a, b) {
                  return a.time - b.time;
                });
                
                // Hide context menu
                if (newDnbElement.hideContextMenu) {
                  newDnbElement.hideContextMenu();
                }
                
                // Show feedback message
                if (that.displayMessage) {
                  var timeStr = H5P.Interactive360Video ? H5P.Interactive360Video.humanizeTime(currentTime) : currentTime.toFixed(2) + 's';
                  var message = t('keyframeAdded', {':time': timeStr}) || ('Keyframe added at ' + timeStr);
                  that.displayMessage(message);
                }
                
                // Trigger re-render of keyframes list if form is open
                if (clickInteractionIndex >= 0 && clickFoundInteraction) {
                  // Try to call renderKeyframesList directly if available
                  if (clickFoundInteraction.renderKeyframesList && typeof clickFoundInteraction.renderKeyframesList === 'function') {
                    clickFoundInteraction.renderKeyframesList();
                  } else {
                    // Fallback: trigger change event on dynamic checkbox
                    if (clickFoundInteraction.$form && clickFoundInteraction.$form.find('.h5p-keyframes-list').length > 0) {
                      var $keyframesContainer = clickFoundInteraction.$form.find('.h5p-keyframes-display');
                      if ($keyframesContainer.length && !$keyframesContainer.hasClass('hide')) {
                        var $dynamicCheckbox = clickFoundInteraction.$form.find('input[type="checkbox"][name*="dynamic"]');
                        if ($dynamicCheckbox.length) {
                          $dynamicCheckbox.trigger('change');
                        }
                      }
                    }
                  }
                }
                
                // Refresh keyframe markers on timeline
                if (that.IV && that.IV.addSliderInteractions && typeof that.IV.addSliderInteractions === 'function') {
                  that.IV.addSliderInteractions();
                }
              }
            });
            
            // Add keyboard support
            $btn.on('keydown', function(e) {
              if (e.which === 13 || e.which === 32) { // Enter or Space
                e.preventDefault();
                e.stopPropagation();
                $btn.trigger('click');
              }
            });
            
            // Button is empty - icon comes from CSS :after pseudo-element (like native buttons)
            // Add button to the button group (prepend to add it at the beginning)
            $buttonGroup.prepend($btn);
          }
        }, ADD_KEYFRAME_BUTTON_DELAY_MS);
      };
      
      // Try to detect when context menu is shown
      // Listen for focus events on the element
      if (newDnbElement.$element) {
        newDnbElement.$element.on('focus.setkeyframe', function() {
          addKeyframeButtonToMenu();
        });
      }
      
      // Also use MutationObserver as fallback
      var observer = new MutationObserver(function(mutations) {
        mutations.forEach(function(mutation) {
          if (mutation.addedNodes && mutation.addedNodes.length > 0) {
            for (var i = 0; i < mutation.addedNodes.length; i++) {
              var node = mutation.addedNodes[i];
              if (node.nodeType === 1 && ($(node).hasClass('h5p-dragnbar-context-menu') || $(node).find('.h5p-dragnbar-context-menu').length > 0)) {
                addKeyframeButtonToMenu();
                break;
              }
            }
          }
        });
      });
      
      // Start observing the document body for context menu additions
      observer.observe(document.body, {
        childList: true,
        subtree: true
      });
      
      newDnbElement.contextMenu.on('contextMenuEdit', function () {
        that.openInteractionDialog(interaction);
        newDnbElement.hideContextMenu();
      });

      newDnbElement.contextMenu.on('contextMenuRemove', function () {
        // Confirm deletion
        that.showConfirmationDialog({
          headerText: t('deleteInteractionTitle'),
          dialogText: t('removeInteraction'),
          cancelText: t('cancel'),
          confirmText: t('confirm'),
        }, removeInteractionDialogActions);
      });

      /**
       * Callback confirm/cancel action
       * @param {boolean} [confirmFlag] Which button is clicked
       */
      const removeInteractionDialogActions = function (confirmFlag) {
        if (confirmFlag) {
          that.removeInteraction(interaction);
          that.dnb.dialog.close();
        }
        that.IV.addSliderInteractions();
        that.dnb.blurAll();
      };

      newDnbElement.contextMenu.on('contextMenuBringToFront', function () {
        // Find interaction index
        var oldZ;
        for (var i = 0; i < that.IV.interactions.length; i++) {
          if (that.IV.interactions[i] === interaction) {
            oldZ = i;
            break;
          }
        }

        // Add to end of params
        that.params.interactions.push(that.params.interactions.splice(oldZ, 1)[0]);

        // Update internally for IV player
        that.IV.interactions.push(that.IV.interactions.splice(oldZ, 1)[0]);

        // Update visuals
        $interaction.appendTo(that.IV.$overlay);
      });

      newDnbElement.contextMenu.on('contextMenuSendToBack', function () {
        // Find interaction index
        var oldZ;
        for (var i = 0; i < that.IV.interactions.length; i++) {
          if (that.IV.interactions[i] === interaction) {
            oldZ = i;
            break;
          }
        }

        // Add to end of params
        that.params.interactions.unshift(that.params.interactions.splice(oldZ, 1)[0]);

        // Update internally for IV player
        that.IV.interactions.unshift(that.IV.interactions.splice(oldZ, 1)[0]);

        // Update visuals
        $interaction.prependTo(that.IV.$overlay);
      });

    }
  };

  /**
   * Called when rendering a new interaction.
   *
   * @param {H5P.Interactive360VideoInteraction} interaction
   * @param {H5P.jQuery} $interaction
   */
  Interactive360VideoEditor.prototype.newInteraction = function (interaction, $interaction) {
    var that = this;
    var libraryName = interaction.getLibraryName();
    var options = {
      cornerLock: (libraryName === 'H5P.Image'),
      disableResize: (libraryName === 'H5P.Link') || interaction.isButton()
    };

    if (!interaction.isButton()) {
      // Add overlay
      $('<div/>', {
        'class': 'h5p-interaction-overlay'
      }).appendTo($interaction);
    }

    if (that.dnb !== undefined) {
      // Add resizing, context menu etc.
      that.addInteractionToDnb(interaction, $interaction, options);
    }

    if (!interaction.isButton()) {
      // Pause video on resizing
      $interaction.children('.h5p-dragnresize-handle').mousedown(function () {
        that.interaction = interaction;
        that.IV.video.pause();
      });
    }

    // Disable the normal dialog
    interaction.dialogDisabled = true;

    $interaction.mousedown(function () {
      // Keep track of last state
      that.IV.lastState = that.IV.currentState;

      that.interaction = interaction;
    }).dblclick(function () {
      if (that.dnb !== undefined) {
        that.openInteractionDialog(interaction);
      }
    }).focus(function () {
      // On focus, show overlay
      that.$focusHandler.addClass('show');
    });
  };

  /**
   * Makes sure the given interaction doesn't stick out of the video container.
   *
   * @param {H5P.jQuery} $interaction
   * @param {Object} interactionParams
   */
  Interactive360VideoEditor.prototype.fit = function ($interaction, interactionParams) {
    var self = this;

    var sizeNPosition = self.dnb.getElementSizeNPosition($interaction);
    var updated = H5P.DragNBar.fitElementInside(sizeNPosition);

    // Set the updated properties
    var style = {};

    if (updated.width !== undefined) {
      interactionParams.width = updated.width / self.IV.scaledFontSize;
      style.width = interactionParams.width + 'em';
    }
    if (updated.left !== undefined) {
      interactionParams.x = updated.left / (sizeNPosition.containerWidth / 100);
      style.left = interactionParams.x + '%';
    }
    if (updated.height !== undefined) {
      interactionParams.height = updated.height / self.IV.scaledFontSize;
      style.height = interactionParams.height + 'em';
    }
    if (updated.top !== undefined) {
      interactionParams.y = updated.top / (sizeNPosition.containerHeight / 100);
      style.top = interactionParams.y + '%';
    }

    // Apply style
    $interaction.css(style);
  };

  /**
   * Revert our customization to the dialog.
   */
  Interactive360VideoEditor.prototype.hideDialog = function () {
    this.IV.hideDialog();
    this.IV.$dialog.children('.h5p-dialog-inner').css({
      height: '',
      width: ''
    });
    this.IV.$dialog.children('.h5p-dialog-hide').show();
    this.IV.$dialog.children('.h5p-dialog-buttons').remove();
  };

  /**
   * Remove interaction from video.
   *
   * @param {number} id
   */
  Interactive360VideoEditor.prototype.removeInteraction = function (interaction) {
    let interactionIndex;
    for (var i = 0; i < this.IV.interactions.length; i++) {
      if (this.IV.interactions[i] === interaction) {
        this.params.interactions.splice(i, 1);
        this.IV.interactions.splice(i, 1);
        interactionIndex = i;
        break;
      }
    }
    H5PEditor.removeChildren(interaction.children);
    interaction.remove();

    // IV has an internal array containing the current visible interactions.
    // The array contains the interaction's array index. In addition to removing
    // the index of the deleted interaction, we need to decrement the index for
    // all interactions with a higher index than the one we have deleted.
    for (let i = this.IV.visibleInteractions.length - 1; i >= 0; i--) {
      if (this.IV.visibleInteractions[i] === interactionIndex) {
        this.IV.visibleInteractions.splice(i, 1);
      }
      else if (this.IV.visibleInteractions[i] > interactionIndex) {
        this.IV.visibleInteractions[i] = this.IV.visibleInteractions[i] - 1;
      }
    }
  };

  /**
   * Returns buttons for the DragNBar.
   *
   * @param {Array} libraries
   * @returns {Array}
   */
  Interactive360VideoEditor.prototype.getButtons = function (libraries) {
    var buttons = [];
    for (var i = 0; i < libraries.length; i++) {
      if (libraries[i].restricted === undefined || !libraries[i].restricted) {
        buttons.push(this.getButton(libraries[i]));
      }
    }

    return buttons;
  };

  /**
   * Find the title for the given library.
   *
   * @param {string} libraryName
   * @returns {string}
   */
  Interactive360VideoEditor.prototype.findLibraryTitle = function (libraryName) {
    if (!this.libraries) {
      return;
    }

    for (var i = 0; i < this.libraries.length; i++) {
      if (this.libraries[i].name === libraryName) {
        return this.getLibraryTitle(this.libraries[i]);
      }
    }
  };

  /**
   * Determines a human readable name for the library to use in the editor.
   *
   * @param {string} library
   * @returns {string}
   */
  Interactive360VideoEditor.prototype.getLibraryTitle = function (library) {
    // Determine title
    switch (library.name) {
      case 'H5P.Summary':
        return 'Statements';
      case 'H5P.Nil':
        return 'Label';
      default:
        return library.title;
    }
  };

  /**
   * Returns button data for the given library.
   *
   * @param {string} library
   * @returns {Object}
   */
  Interactive360VideoEditor.prototype.getButton = function (library) {
    var that = this;
    var id = library.name.split('.')[1].toLowerCase();

    return {
      id: id,
      title: that.getLibraryTitle(library),
      createElement: function () {
        return that.addInteraction(library.uberName);
      }
    };
  };

  /**
   * Add a new interaction to the interactive 360 video.
   *
   * @param {string|object} library Content type or parameters
   * @param {object} [options] Override the default options
   * @returns {H5P.jQuery}
   */
  Interactive360VideoEditor.prototype.addInteraction = function (library, options) {
    this.IV.$overlay.addClass('h5p-visible');
    options = options || {};
    var self = this;
    self.IV.video.pause();

    var params;
    if (!(library instanceof String || typeof library === 'string')) {
      params = library;
    }

    var from = Math.floor(self.IV.video.getCurrentTime() * 1000) / 1000;
    if (!params) {
      var type = library.split(' ')[0];

      params = {
        x: 47.813153766, // Center button
        y: 46.112273361,
        width: 10,
        height: 10,
        duration: {
          from: from,
          to: from + 10
        },
        libraryTitle: self.findLibraryTitle(type)
      };
      if (options.action) {
        params.action = options.action;
        params.displayType = options.displayType ? options.displayType : 'poster';
      }
      else {
        params.action = {
          library: library,
          params: {}
        };
      }
      if (options.width && options.height && !options.displayType) {
        params.width = options.width * this.pToEm;
        params.height = options.height * this.pToEm;
      }
      params.action.subContentId = H5P.createUUID();

      if (type === 'H5P.Nil') {
        params.label = 'Lorem ipsum dolor sit amet...';
      }
      else if (type === 'H5P.Link') {
        // Links are always posters
        params.displayType = 'poster';
      }
      if (options.pasted) {
        params.pasted = true;
      }
      if (type === 'H5P.MultiMediaChoice') {
        params.action.params.behaviour = { aspectRatio: '16to9' }
      }
    }
    else {
      // Change starting time, but keep the same length
      params.duration.to = from + (params.duration.to - params.duration.from);
      params.duration.from = from;
    }

    var duration = Math.floor(self.IV.video.getDuration());
    if (params.duration.to > duration) {
      // Keep interaction inside video play time
      params.duration.to = duration;
    }

    // Make sure we don't overlap another visible element
    var size = window.getComputedStyle(this.IV.$videoWrapper[0]);
    var widthToPx = parseFloat(size.width) / 100;
    var heightToPx = parseFloat(size.height) / 100;
    var pos = {
      x: params.x * widthToPx,
      y: params.y * heightToPx
    };
    this.dnb.avoidOverlapping(pos, {
      width: params.width * this.IV.scaledFontSize,
      height: params.height * this.IV.scaledFontSize,
    });
    params.x = pos.x / widthToPx;
    params.y = pos.y / heightToPx;

    self.params.interactions.push(params);
    var i = self.params.interactions.length - 1;
    self.interaction = self.IV.initInteraction(i);
    self.processInteraction(self.interaction, params);

    var $interaction = self.interaction.toggle(from);
    this.IV.addSliderInteractions();
    return $interaction;
  };

  /**
   * Set new video params and remove old player.
   *
   * @param {Object} files
   */
  Interactive360VideoEditor.prototype.setVideo = function (files) {
    this.video = files;
    // Remove any existing validation warning when video changes
    if (this.$validationWarning) {
      this.$validationWarning.remove();
      this.$validationWarning = null;
    }
    
    // Validate that YouTube videos are not used (360° videos require file uploads)
    if (files && Array.isArray(files) && files.length > 0) {
      var hasYouTube = false;
      for (var i = 0; i < files.length; i++) {
        var file = files[i];
        // Check if it's a YouTube video (has path with youtube.com or youtu.be, or source type is YouTube)
        if (file && (
          (file.path && (file.path.indexOf('youtube.com') !== -1 || file.path.indexOf('youtu.be') !== -1)) ||
          (file.source && (file.source.indexOf('youtube.com') !== -1 || file.source.indexOf('youtu.be') !== -1)) ||
          (file.mime && file.mime === 'video/youtube')
        )) {
          hasYouTube = true;
          break;
        }
      }
      
      if (hasYouTube) {
        this.showYouTubeError();
        // Clear the video to prevent using YouTube
        this.video = undefined;
        if (this.params && this.params.video) {
          this.params.video.files = [];
        }
        return;
      }
    }
    
    // Clear bookmarks and endscreens when video is removed (files is undefined/null/empty)
    // This prevents old bookmarks/endscreens from persisting when a new video is uploaded
    if (!files || (Array.isArray(files) && files.length === 0)) {
      if (this.params) {
        this.params.bookmarks = [];
        this.params.endscreens = [];
      }
    }
    
    this.deleteIVInstance();
  };

  /**
   * Set new poster and remove old player.
   *
   * @param {Object} poster
   */
  Interactive360VideoEditor.prototype.setPoster = function (poster) {
    this.poster = poster;
    this.deleteIVInstance();
  };

  /**
   * Validate if the uploaded video is a valid 360° video.
   * Checks aspect ratio (should be approximately 2:1 for equirectangular 360° videos).
   * Shows a warning message if validation fails, but allows user to proceed.
   */
  Interactive360VideoEditor.prototype.validate360Video = function () {
    var that = this;
    
    // Remove any existing validation warning
    if (this.$validationWarning) {
      this.$validationWarning.remove();
      this.$validationWarning = null;
    }
    
    if (!this.IV || !this.IV.threeVideoElement) {
      return;
    }
    
    var videoElement = this.IV.threeVideoElement;
    
    // Check if video metadata is available
    if (!videoElement.videoWidth || !videoElement.videoHeight) {
      // Video metadata not loaded yet, try again later
      setTimeout(function() {
        that.validate360Video();
      }, 500);
      return;
    }
    
    var width = videoElement.videoWidth;
    var height = videoElement.videoHeight;
    var aspectRatio = width / height;
    
    // 360° equirectangular videos typically have a 2:1 aspect ratio
    // Allow some tolerance: 1.8 to 2.2
    var minAspectRatio = 1.8;
    var maxAspectRatio = 2.2;
    var isValid360 = aspectRatio >= minAspectRatio && aspectRatio <= maxAspectRatio;
    
    if (!isValid360) {
      // Show warning message
      this.show360VideoWarning(width, height, aspectRatio);
    }
  };

  /**
   * Show error message for YouTube videos (not supported).
   */
  Interactive360VideoEditor.prototype.showYouTubeError = function () {
    var that = this;
    
    // Create error message
    this.$validationWarning = $('<div>', {
      'class': 'h5p-iv-message-popup h5p-360-video-warning',
      'html': t('youtubeNotSupported') || 'YouTube videos are not supported for Interactive 360 Video. Please upload video files directly (MP4, WebM, etc.).'
    });
    
    // Add close button
    var $closeButton = $('<button>', {
      'class': 'h5p-360-video-warning-close',
      'type': 'button',
      'aria-label': t('close'),
      'html': '×',
      'click': function(e) {
        e.stopPropagation();
        that.$validationWarning.fadeOut(300, function() {
          $(this).remove();
        });
        that.$validationWarning = null;
      }
    });
    
    this.$validationWarning.append($closeButton);
    
    // Insert warning into editor
    if (this.$editor && this.$editor.length) {
      this.$editor.prepend(this.$validationWarning);
    } else if (this.$item && this.$item.length) {
      this.$item.prepend(this.$validationWarning);
    }
    
    // Auto-hide after timeout
    setTimeout(function() {
      if (that.$validationWarning) {
        that.$validationWarning.fadeOut(300, function() {
          $(this).remove();
        });
        that.$validationWarning = null;
      }
    }, VALIDATION_WARNING_AUTO_HIDE_MS);
  };

  /**
   * Show warning message for non-360° video.
   *
   * @param {number} width - Video width
   * @param {number} height - Video height
   * @param {number} aspectRatio - Video aspect ratio
   */
  Interactive360VideoEditor.prototype.show360VideoWarning = function (width, height, aspectRatio) {
    var that = this;
    
    if (!this.IV || !this.IV.$videoWrapper) {
      return;
    }
    
    // Create warning message
    this.$validationWarning = $('<div>', {
      'class': 'h5p-iv-message-popup h5p-360-video-warning',
      'html': t('video360Warning', {
        ':width': width,
        ':height': height,
        ':aspectRatio': aspectRatio.toFixed(2)
      })
    });
    
    // Add close button
    var $closeButton = $('<button>', {
      'class': 'h5p-360-video-warning-close',
      'type': 'button',
      'aria-label': t('close'),
      'html': '×',
      'click': function(e) {
        e.stopPropagation();
        that.$validationWarning.fadeOut(300, function() {
          $(this).remove();
        });
        that.$validationWarning = null;
      }
    });
    
    this.$validationWarning.append($closeButton);
    
    // Insert warning into video wrapper
    this.IV.$videoWrapper.append(this.$validationWarning);
    
    // Auto-hide after timeout
    setTimeout(function() {
      if (that.$validationWarning) {
        that.$validationWarning.fadeOut(300, function() {
          $(this).remove();
        });
        that.$validationWarning = null;
      }
    }, VALIDATION_WARNING_AUTO_HIDE_MS);
  };

  /**
   * Deletes the IV instance, and cleans up relevant listeners
   */
  Interactive360VideoEditor.prototype.deleteIVInstance = function () {
    if (this.IV !== undefined) {
      $(window).off(this.resizeId);
      delete this.IV;
    }
  };

  /**
   * Disable guided tour
   *
   * @method disableGuidedTour
   */
  Interactive360VideoEditor.disableGuidedTour = function () {
    Interactive360VideoEditor.showGuidedTour = false;
  };
  Interactive360VideoEditor.showGuidedTour = true;
  /**
   * Start the guided tour if not disabled
   *
   * @method startGuidedTour
   * @param  {Boolean}        force If true, don't care if user already has seen it
   */
  Interactive360VideoEditor.prototype.startGuidedTour = function (force) {
    if (Interactive360VideoEditor.showGuidedTour) {
      H5PEditor.Interactive360Video.GuidedTours.start(this.currentTabIndex, force || false, t);
      // Make sure the guided tour stays behind other important popups
    }
  };

  /**
   * Append field to wrapper.
   *
   * @param {H5P.jQuery} $wrapper
   */
  Interactive360VideoEditor.prototype.appendTo = function ($wrapper) {
    var self = this;
    // Added to support older versions of core. Needed when using IV in CP.
    var $libwrap = $wrapper.parent().parent();
    if ($libwrap.hasClass('libwrap')) {
      $libwrap.addClass('h5p-interactive360video-editor');
    }

    this.$item = $(this.createHtml()).appendTo($wrapper);
    this.$editor = this.$item.children('.h5peditor-interactions');
    this.$errors = this.$item.children('.h5p-errors');
    this.$bar = this.$item.children('.h5peditor-dragnbar');

    if (Interactive360VideoEditor.showGuidedTour) {
      const $tourParent = $('.field-name-extraTitle', $libwrap);

      $('<span>', {
        'class': 'h5peditor-guided-tour',
        html: t('tourButtonStart'),
        click: function () {
          self.startGuidedTour(true);
          return false;
        }
      }).appendTo($tourParent);
      self.startGuidedTour();

      // Make sure guided tour displays in fullscreen
      // (since it's outside the IV Editor wysiwyg...)
      self.on('formentersemifullscreen', function () {
        $('.shepherd-step.h5p').css('display', '');
      });
    }
  };

  /**
   * Create HTML for the field.
   *
   * @returns {string}
   */
  Interactive360VideoEditor.prototype.createHtml = function () {
    return H5PEditor.createItem(this.field.widget, '<div class="h5peditor-interactions"></div>');
  };

  /**
   * Create HTML for the no video source message.
   *
   * @param {Object} parent
   * @returns {jQuery}
   */
  Interactive360VideoEditor.prototype.noVideoSourceMessage = function (parent) {
    var $html = $('<div/>');

    $('<div/>', {
      'class': 'h5p-no-video-icon',
      appendTo: $html
    });

    $('<div/>', {
      'class': 'h5p-no-video-title',
      text: t('noVideoSource'),
      appendTo: $html
    });

    $('<div/>', {
      'class': 'h5p-no-video-text',
      text: t('selectVideo'),
      appendTo: $html
    });

    $('<button/>', {
      'class': 'h5p-no-video-button h5p-joubelui-button',
      type: 'button',
      text: t('tourButtonBack'),
      click: function () {
        parent.$tabs[0].click();
      },
      appendTo: $html
    });

    return $html;
  };

  /**
   * Validate the current field.
   *
   * @returns {boolean}
   */
  Interactive360VideoEditor.prototype.validate = function () {
    // We must stops the playpack of any media!
    if (this.IV && this.IV.video) {
      this.IV.video.pause();
    }

    // Run validate on interactions to trigger the storing of values
    if (this.IV) {
      for (var i = 0; i < this.IV.interactions.length; i++) {
        var interaction = this.IV.interactions[i];
        for (var j = 0; j < interaction.children.length; j++) {
          interaction.children[j].validate();
        }
      }
    }
    this.trigger('validate');
    return true; // An interactive 360 video is always valid :-)
  };

  /**
   * Remove this item.
   */
  Interactive360VideoEditor.prototype.remove = function () {
    this.trigger('remove');
    if (this.dnb !== undefined) {
      this.dnb.remove();
    }
    H5PEditor.Interactive360Video.GuidedTours.remove();
    this.$item.remove();
  };

  /**
   * Collect functions to execute once the tree is complete.
   *
   * @param {function} ready
   */
  Interactive360VideoEditor.prototype.ready = function (ready) {
    if (this.passReadies) {
      this.parent.ready(ready);
    }
    else {
      this.readies.push(ready);
    }
  };

  /**
   * Translate UI texts for this library.
   *
   * @private
   * @param {string} key
   * @param {Object} [vars] Placeholders
   * @returns {string}
   */
  var t = Interactive360VideoEditor.t = function (key, vars) {
    return H5PEditor.t('H5PEditor.Interactive360Video', key, vars);
  };

  /**
   * Look for field with the given name in the given collection.
   *
   * @private
   * @param {string} name of field
   * @param {Array} fields collection to look in
   * @returns {Object} field object
   */
  var findField = function (name, fields) {
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].name === name) {
        return fields[i];
      }
    }
  };

  /**
   * Clamp a value to the range 0-100
   * @param {number} value - Value to clamp
   * @returns {number} Clamped value between 0 and 100
   */
  var clampPercent = function (value) {
    return Math.max(0, Math.min(100, value));
  };

  /**
   * Hide the given fields from the given form.
   *
   * @private
   * @param {Array} interactionFields to be form
   * @param {Array} fields to hide
   */
  var hideFields = function (interactionFields, fields) {
    // Find and hide fields in list
    for (var i = 0; i < fields.length; i++) {
      var field = findField(fields[i], interactionFields);
      if (field) {
        field.widget = 'none';
      }
    }
  };

  /**
   * A maintained list of strings with content types that has a score.
   * @type {string[]}
   */
  Interactive360VideoEditor.XAPI_QUESTION_TYPES = [
    'H5P.MultiChoice',
    'H5P.SingleChoiceSet',
    'H5P.Blanks',
    'H5P.DragQuestion',
    'H5P.Summary',
    'H5P.MarkTheWords',
    'H5P.DragText',
    'H5P.TrueFalse'
  ];

  return Interactive360VideoEditor;
})(H5P.jQuery);
